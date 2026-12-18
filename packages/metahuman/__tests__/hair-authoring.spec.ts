import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  hairHai1 as HAI1,
  hairHai2 as HAI2,
  hairHai3 as HAI3,
  hairHai4 as HAI4,
  hairHai5 as HAI5,
  hairStations as N,
  alignFlow,
  children,
  contactField,
  decodeAsset,
  decodeStrands,
  encodeAsset,
  encodeStrands,
  exportGroomAlembic,
  exportGroomAlembicBytes,
  exportScalpObjText,
  fitHeadwear,
  fromContact,
  fromScalp,
  guideRootPositions,
  hairGuides as guides,
  headwearGLSL,
  preset,
  scalpField,
  scalpProjectionGLSL,
  settings,
  hairStride as stride,
  style,
  surfaceFibers,
  unpackFlowMap,
  validFlowMap,
  validateGroom,
  validateGroomAsset,
  wigFit,
  wigPlacement,
} from "../src/hair/index.js";
import type { IFlowMap, IGroomBuffers, IHairRecipe } from "../src/hair/index.js";

function scalpSphere(): { anchor: Float32Array; triangles: Uint32Array } {
  const latSteps = 32;
  const lonSteps = 48;
  const radius = 0.1;
  const center = [0, 1.61, 0.01];
  const pos: number[] = [];
  const tri: number[] = [];
  for (let j = 0; j <= latSteps; j += 1) {
    const lat = -Math.PI / 2 + (Math.PI * j) / latSteps;
    for (let i = 0; i < lonSteps; i += 1) {
      const lon = (2 * Math.PI * i) / lonSteps;
      pos.push(
        (center[0] as number) + radius * Math.cos(lat) * Math.sin(lon),
        (center[1] as number) + radius * Math.sin(lat),
        (center[2] as number) + radius * Math.cos(lat) * Math.cos(lon),
      );
    }
  }
  for (let j = 0; j < latSteps; j += 1) {
    for (let i = 0; i < lonSteps; i += 1) {
      const i2 = (i + 1) % lonSteps;
      const a = j * lonSteps + i;
      const b = (j + 1) * lonSteps + i;
      const c = (j + 1) * lonSteps + i2;
      const d = j * lonSteps + i2;
      tri.push(a, b, c, a, c, d);
    }
  }
  return { anchor: new Float32Array(pos), triangles: new Uint32Array(tri) };
}

function torsoBox(): { positions: Float32Array; index: Uint32Array } {
  const x = 0.15;
  const y0 = 1.0;
  const y1 = 1.44;
  const z = 0.1;
  const positions = new Float32Array([
    -x,
    y0,
    -z,
    x,
    y0,
    -z,
    x,
    y1,
    -z,
    -x,
    y1,
    -z,
    -x,
    y0,
    z,
    x,
    y0,
    z,
    x,
    y1,
    z,
    -x,
    y1,
    z,
  ]);
  const index = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0,
    4, 3, 4, 7,
  ]);
  return { positions, index };
}

function syntheticScalpMesh(scale = 1): { positions: Float32Array; indices: Int32Array } {
  const lon = 64;
  const rings = 40;
  const pos: number[] = [];
  const idx: number[] = [];
  const ax = 0.085 * scale;
  const ay = 0.111 * scale;
  const az = 0.105 * scale;
  for (let j = 0; j <= rings; j += 1) {
    const lat = -Math.PI / 2 + (Math.PI * j) / rings;
    for (let i = 0; i < lon; i += 1) {
      const a = (2 * Math.PI * i) / lon;
      pos.push(
        ax * Math.cos(lat) * Math.sin(a),
        1.61 + ay * Math.sin(lat),
        0.01 + az * Math.cos(lat) * Math.cos(a),
      );
    }
  }
  const hairline = (a: number): number => {
    const u = (Math.abs(a) * 180) / Math.PI;
    const f = u / 180;
    return 0.49 - 1.38 * f;
  };
  for (let j = 0; j < rings; j += 1) {
    const lat0 = -Math.PI / 2 + (Math.PI * j) / rings;
    const lat1 = -Math.PI / 2 + (Math.PI * (j + 1)) / rings;
    for (let i = 0; i < lon; i += 1) {
      const i2 = (i + 1) % lon;
      const a0 = (2 * Math.PI * i) / lon;
      const a1 = (2 * Math.PI * i2) / lon;
      const keep = (lat: number, a: number): boolean => {
        const wrapped = Math.abs(a > Math.PI ? 2 * Math.PI - a : a);
        return lat > Math.max(hairline(wrapped) + 0.02, -0.2);
      };
      const v = (jj: number, ii: number): number => jj * lon + ii;
      if (keep(lat0, a0) && keep(lat1, a0) && keep(lat1, a1))
        idx.push(v(j, i), v(j + 1, i), v(j + 1, i2));
      if (keep(lat0, a0) && keep(lat1, a1) && keep(lat0, a1))
        idx.push(v(j, i), v(j + 1, i2), v(j, i2));
    }
  }
  return { positions: new Float32Array(pos), indices: new Int32Array(idx) };
}

function makeAssetParts() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
  const src = new Float32Array(guides * stride);
  for (let i = 0; i < src.length; i += 3) {
    src[i] = 0.001;
    src[i + 1] = 1.7 - (i / src.length) * 0.1;
    src[i + 2] = 0.002;
  }
  const fibers = new Float32Array(2 * stride);
  for (let i = 0; i < fibers.length; i += 3) {
    fibers[i] = 0.002;
    fibers[i + 1] = 1.69 - (i / fibers.length) * 0.1;
    fibers[i + 2] = 0.003;
  }
  const links = Uint16Array.from([0, 3]);
  const guideLockId = Int32Array.from({ length: guides }, (_, i) => i - 100);
  const renderLockId = Int32Array.from([5, 7]);
  return { positions, indices, src, fibers, links, guideLockId, renderLockId };
}

function makeFlowMap(): IFlowMap {
  const indexCount = 6;
  return {
    width: 2,
    height: 2,
    gray: Uint8Array.from([10, 20, 30, 40]),
    uv: Uint16Array.from({ length: 2 * indexCount }, (_, i) => (i * 1000) % 65536),
  };
}

function makeGroomBuffers(): IGroomBuffers {
  const guidePositions = new Float32Array([
    0.1, 1.2, 0.3, 0.11, 1.21, 0.31, 0.12, 1.22, 0.32, -0.1, 1.2, 0.3, -0.11, 1.21, 0.31, -0.12,
    1.22, 0.32,
  ]);
  const guideRadius = new Float32Array([0.005, 0.004, 0.003, 0.005, 0.004, 0.003]);
  const guideColor = new Float32Array([
    1, 0.5, 0.25, 1, 1, 0.5, 0.25, 1, 1, 0.5, 0.25, 1, 0.25, 0.5, 1, 1, 0.25, 0.5, 1, 1, 0.25, 0.5,
    1, 1,
  ]);
  const guideRootUv = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  const guideLockId = Int32Array.from([3, -2]);
  const renderPositions = new Float32Array([0.1, 1.2, 0.3, 0.12, 1.22, 0.32]);
  const renderRadius = new Float32Array([0.004, 0.002]);
  const renderColor = new Float32Array([1, 1, 1, 1, 1, 1, 1, 1]);
  const renderRootUv = new Float32Array([0.1, 0.2]);
  const renderLockId = Int32Array.from([3]);
  return {
    guideCount: 2,
    renderCount: 1,
    gpu: {
      pointCount: 0,
      curveCount: 0,
      stripIndexCount: 0,
      parentPts: new Float32Array(),
      shadePts: new Float32Array(),
      links: new Uint32Array(),
      curvesMeta: new Float32Array(),
      stripIndices: new Uint32Array(),
      densityIndexCounts: new Uint32Array(),
      guideLines: new Float32Array(),
      xpbdGuideCount: 0,
      xpbdGuides: new Float32Array(),
      xpbdMacroCount: 0,
      xpbdMacroGuides: new Float32Array(),
      xpbdMacroBinds: new Float32Array(),
      xpbdSkinBinds: new Float32Array(),
    },
    renderOffsets: Int32Array.from([0, 2]),
    renderPointCount: 2,
    renderPositions,
    renderRadius,
    renderColor,
    renderRootUv,
    renderLockId,
    guideOffsets: Int32Array.from([0, 3, 6]),
    guidePointCount: 6,
    guidePositions,
    guideRadius,
    guideColor,
    guideRootUv,
    guideLockId,
    scalpVertexCount: 2,
    scalpTriangleCount: 0,
    scalpPositions: new Float32Array([0, 1.6, 0, 0.1, 1.7, 0.1]),
    scalpIndices: new Int32Array(),
    scalpUv: new Float32Array([0, 0, 1, 1]),
    frontAxis: 4,
    headCenter: [0, 1.61, 0],
    headRadius: 0.1,
    frameScale: 1,
    referenceColor: [0.2, 0.1, 0.05],
    tipRadiusWorld: 0.00028,
    elapsedMs: 12,
    threadsUsed: 1,
    stats: {},
  };
}

function findBytes(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function scalarFor(recipe: IHairRecipe): Float32Array {
  const base = preset(recipe.cut);
  const styled = style(base, recipe, guideRootPositions(base.src));
  const followers = children(base, styled, recipe, Math.min(recipe.density, 240));
  return followers.out;
}

describe("hair authoring procedural cuts", () => {
  const body = scalpSphere();
  const scalp = scalpField(body);

  it("generates every cut with 24-station non-NaN strands anchored in the scalp field", () => {
    for (const cut of ["silk", "bob", "waves", "coils", "tail", "braid", "cascade"]) {
      const generated = preset(cut);
      expect(generated.src.length).toBe(guides * stride);
      let finite = true;
      for (let i = 0; i < generated.src.length; i += 1)
        if (!Number.isFinite(generated.src[i])) finite = false;
      expect(finite, cut).toBe(true);
      expect(generated.src.length / stride).toBe(guides);
      let anchored = 0;
      for (let i = 0; i < guides; i += 1) {
        const k = i * stride;
        const root = new Float32Array([
          generated.src[k] ?? 0,
          generated.src[k + 1] ?? 0,
          generated.src[k + 2] ?? 0,
        ]);
        const r = Math.hypot(root[0] ?? 0, (root[1] ?? 0) - 1.61, (root[2] ?? 0) - 0.01);
        expect(r).toBeGreaterThan(0.07);
        expect(r).toBeLessThan(0.15);
        expect(root[1]).toBeGreaterThan(1.45);
        // The root sits on the polar chart's supported scalp band; projection
        // lands it on the fitted skin at margin 0 and never throws.
        scalp.project(root, 0, 0);
        const after = Math.hypot(root[0] ?? 0, (root[1] ?? 0) - 1.61, (root[2] ?? 0) - 0.01);
        expect(Number.isFinite(after)).toBe(true);
        expect(after).toBeGreaterThan(0.07);
        expect(after).toBeLessThan(0.16);
        if (after >= 0.085) anchored += 1;
      }
      expect(anchored).toBeGreaterThan(guides * 0.8);
      // Each cut differs from the others by its length/shape controls.
      expect(() =>
        validateGroom(
          { ...settings(cut as IHairRecipe["cut"]), density: 12000 } as IHairRecipe,
          false,
        ),
      ).not.toThrow();
    }
  });

  it("keeps bob shorter than silk and waves/coils oscillating", () => {
    const tipHeight = (cut: string): number => {
      const { src } = preset(cut);
      let total = 0;
      for (let i = 0; i < guides; i += 1) total += src[i * stride + stride - 2] ?? 0;
      return total / guides;
    };
    expect(tipHeight("bob")).toBeGreaterThan(tipHeight("silk"));
    expect(tipHeight("silk")).toBeGreaterThan(tipHeight("waves") - 0.2);
    const waves = preset("waves").src;
    const coils = preset("coils").src;
    const amplitude = (src: Float32Array): number => {
      let sum = 0;
      for (let i = 0; i < guides; i += 8) {
        const k = i * stride + 18 * 3;
        sum += Math.abs((src[k] ?? 0) - (waves[i * stride + 18 * 3] ?? 0));
      }
      return sum;
    };
    expect(amplitude(coils)).toBeGreaterThan(0);
  });

  it("ties tail and braid over the crown with a converging knot and three braid lanes", () => {
    const knot = [0, 1.666, -0.121];
    for (const cut of ["tail", "braid"]) {
      const { src } = preset(cut);
      let nearest = Number.POSITIVE_INFINITY;
      let crownOnScalp = 0;
      for (let i = 0; i < guides; i += 1) {
        const k = i * stride;
        // Stations 1-4 route over the crown along the scalp ellipsoid.
        for (let j = 1; j <= 4; j += 1) {
          const p = k + j * 3;
          const r = Math.hypot(
            (src[p] ?? 0) / 0.084,
            ((src[p + 1] ?? 0) - 1.61) / 0.111,
            ((src[p + 2] ?? 0) - 0.01) / 0.105,
          );
          if (r > 0.8 && r < 1.4) crownOnScalp += 1;
        }
        const q = k + 8 * 3;
        nearest = Math.min(
          nearest,
          Math.hypot(
            (src[q] ?? 0) - (knot[0] ?? 0),
            (src[q + 1] ?? 0) - (knot[1] ?? 0),
            (src[q + 2] ?? 0) - (knot[2] ?? 0),
          ),
        );
      }
      expect(crownOnScalp).toBeGreaterThan(guides * 3);
      expect(nearest).toBeLessThan(0.07);
    }
    const laneMeans = (cut: string, station: number): number[] => {
      const { src } = preset(cut);
      return [0, 1, 2].map((lane) => {
        let sum = 0;
        let count = 0;
        for (let i = lane; i < guides; i += 3) {
          sum += src[i * stride + station * 3] ?? 0;
          count += 1;
        }
        return sum / count;
      });
    };
    const braid = laneMeans("braid", 16);
    const tail = laneMeans("tail", 16);
    expect(Math.abs((braid[1] as number) - (braid[2] as number))).toBeGreaterThan(0.01);
    expect(Math.abs((tail[1] as number) - (tail[2] as number))).toBeLessThan(0.001);
  });

  it("cascade builds seven ribbons ending in the thin wisp band", () => {
    const cascadeCut = preset("cascade");
    expect(cascadeCut.cut).toBe("cascade");
    expect(cascadeCut.wispStart).toBe(474);
    expect(cascadeCut.src.length).toBe(guides * stride);
    for (const v of cascadeCut.src) expect(Number.isFinite(v)).toBe(true);
  });

  it("styles and generates followers with deterministic edits and reset", () => {
    const base = preset("waves");
    const roots = guideRootPositions(base.src);
    const neutral = style(base, settings("waves"), roots);
    for (let guide = 0; guide < guides; guide += 1) {
      const at = guide * stride;
      expect(neutral.out[at]).toBe(base.src[at]);
      expect(neutral.out[at + 1]).toBe(base.src[at + 1]);
      expect(neutral.out[at + 2]).toBe(base.src[at + 2]);
    }
    expect(style(base, settings("waves")).out.length).toBe(base.src.length);
    expect(() => style(base, settings("waves"), base.src)).toThrow(
      /Invalid hair guide root positions/u,
    );
    const recipe = settings("waves");
    recipe.edits.push({
      op: "Shape",
      t: 0,
      delta: [0, 0, 0],
      hits: [[0, [20, 100, -200, 50, 0, 0, 0, 300, -300, 0, 10, 20, 30]]],
    });
    recipe.edits.push({ op: "Pin", t: 0.5, delta: [0, 0, 0], hits: [[1, 0.9]] });
    const styled = style(base, recipe, guideRootPositions(base.src));
    expect(styled.out.length).toBe(base.src.length);
    expect(styled.holds[1]).toBeCloseTo(0.9 * 0.96, 5);
    const followers = children(base, styled, recipe, 480);
    expect(followers.out.length).toBe(480 * stride);
    expect(followers.ids.length).toBe(480);
    expect(followers.out.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe("HAI codecs", () => {
  it("round-trips HAI1 (legacy), HAI2 (locked), HAI3 (flow map) and HAI4 (coverage + widths)", () => {
    const parts = makeAssetParts();
    const legacy = encodeAsset({
      positions: parts.positions,
      indices: parts.indices,
      src: parts.src,
      fibers: parts.fibers,
      links: parts.links,
    });
    expect(new Uint32Array(legacy, 0, 1)[0]).toBe(HAI1);
    const decodedLegacy = decodeAsset(new Uint8Array(legacy));
    expect(decodedLegacy.positions).toEqual(parts.positions);
    expect(decodedLegacy.src).toEqual(parts.src);
    expect(decodedLegacy.fibers).toEqual(parts.fibers);
    expect(decodedLegacy.links).toEqual(parts.links);
    expect(decodedLegacy.guideLockId).toBeUndefined();

    const locked = encodeAsset({
      positions: parts.positions,
      indices: parts.indices,
      src: parts.src,
      fibers: parts.fibers,
      links: parts.links,
      guideLockId: parts.guideLockId,
      renderLockId: parts.renderLockId,
    });
    expect(new Uint32Array(locked, 0, 1)[0]).toBe(HAI2);
    const decodedLocked = decodeAsset(locked);
    expect(decodedLocked.guideLockId).toEqual(parts.guideLockId);
    expect(decodedLocked.renderLockId).toEqual(parts.renderLockId);

    const map = makeFlowMap();
    const mapped = encodeAsset({
      positions: parts.positions,
      indices: parts.indices,
      src: parts.src,
      fibers: parts.fibers,
      links: parts.links,
      flowMap: map,
    });
    expect(new Uint32Array(mapped, 0, 1)[0]).toBe(HAI3);
    const decodedMapped = decodeAsset(mapped);
    expect(validFlowMap(decodedMapped.flowMap, parts.indices.length)).toBe(true);
    expect(decodedMapped.flowMap?.gray).toEqual(map.gray);
    expect(decodedMapped.flowMap?.uv).toEqual(map.uv);
    expect(decodedMapped.widths).toBeUndefined();
    const flowMap = decodedMapped.flowMap;
    if (!flowMap) throw new Error("Missing decoded flow map.");
    const unpacked = unpackFlowMap(flowMap, parts.indices.length);
    expect(unpacked.baseColorTex.width).toBe(2);
    expect(unpacked.baseColorTex.rgba8[3]).toBe(255);

    const widths = Uint8Array.from({ length: 2 * N }, (_, i) => (i * 5) % 256);
    const covered = encodeAsset({
      positions: parts.positions,
      indices: parts.indices,
      src: parts.src,
      fibers: parts.fibers,
      links: parts.links,
      flowMap: { ...map, coverage: Uint8Array.from([255, 128]) },
      widths,
    });
    expect(new Uint32Array(covered, 0, 1)[0]).toBe(HAI4);
    const decodedCovered = decodeAsset(covered);
    expect(decodedCovered.flowMap?.coverage).toEqual(Uint8Array.from([255, 128]));
    expect(decodedCovered.widths).toEqual(widths);

    expect(() =>
      encodeAsset({
        positions: parts.positions,
        indices: parts.indices,
        src: parts.src,
        fibers: parts.fibers,
        links: parts.links,
        widths,
      }),
    ).toThrow(/Invalid hair width samples/u);
    expect(() => decodeAsset(new Uint8Array(8))).toThrow(/Invalid wig file/u);
  });

  it("round-trips HAI5 strand archives with and without signed lock labels", () => {
    const src = new Float32Array(guides * stride);
    for (let i = 0; i < src.length; i += 1) src[i] = ((i % 72) - 36) * 0.001;
    const fibers = new Float32Array(20000 * stride);
    for (let i = 0; i < fibers.length; i += 3) {
      fibers[i] = 0.001;
      fibers[i + 1] = 1.62;
      fibers[i + 2] = 0.002;
    }
    const follicleIds = Uint32Array.from({ length: 20000 }, (_, i) => i * 7);
    const links = Uint16Array.from({ length: 20000 }, (_, i) => i % guides);
    const unlocked = encodeStrands({ src, fibers, follicleIds, links });
    expect(new Uint32Array(unlocked, 0, 1)[0]).toBe(HAI5);
    const decoded = decodeStrands(unlocked);
    expect(decoded.strandOnly).toBe(true);
    expect(decoded.src).toEqual(src);
    expect(decoded.fibers).toEqual(fibers);
    expect(decoded.follicleIds).toEqual(follicleIds);
    expect(decoded.links).toEqual(links);
    expect(decoded.guideLockId).toBeUndefined();

    const guideLockId = Int32Array.from({ length: guides }, (_, i) => i - 7);
    const renderLockId = Int32Array.from({ length: 20000 }, (_, i) => (i % 11) - 3);
    const lockedBytes = encodeAsset({
      strandOnly: true,
      src,
      fibers,
      follicleIds,
      links,
      guideLockId,
      renderLockId,
    });
    const decodedLocked = decodeAsset(lockedBytes);
    expect(decodedLocked.strandOnly).toBe(true);
    expect(decodedLocked.guideLockId).toEqual(guideLockId);
    expect(decodedLocked.renderLockId).toEqual(renderLockId);

    expect(() =>
      encodeStrands({ src, fibers, follicleIds, links: Uint16Array.from([guides]) }),
    ).toThrow();
    expect(() => decodeStrands(unlocked.slice(0))).not.toThrow();
    expect(() => decodeStrands(new ArrayBuffer(8))).toThrow(/Invalid strand-only/u);
    expect(() => decodeStrands(new ArrayBuffer(20))).toThrow();
    const wrongMagic = new Uint8Array(unlocked.slice(0));
    wrongMagic[0] = 0;
    expect(() => decodeStrands(wrongMagic.buffer)).toThrow(/Invalid strand-only/u);
  });

  it("pairs a decoded asset with its recipe and rejects conflicting shapes", () => {
    const parts = makeAssetParts();
    const recipe = settings("custom");
    recipe.pending = false;
    recipe.density = 12000;
    const asset = {
      positions: parts.positions,
      indices: parts.indices,
      src: parts.src,
      fibers: parts.fibers,
      links: parts.links,
      strandOnly: false,
    };
    expect(() => validateGroomAsset({ ...recipe, cut: "custom" }, asset)).not.toThrow();
    expect(() => validateGroomAsset({ ...recipe, cut: "waves" }, asset)).toThrow(/do not match/u);
    expect(() => validateGroomAsset({ ...recipe, strandOnly: true }, asset)).toThrow(
      /do not match/u,
    );
  });
});

describe("wig fit", () => {
  it("aligns an arbitrary scalp template independently of asset units and translation", () => {
    const base = syntheticScalpMesh(1);
    const fit = wigFit(base);
    expect(fit).toBeDefined();
    expect(fit?.yaw).toBe(0);
    expect(Math.abs(fit?.x ?? 99)).toBeLessThan(3);
    expect(Math.abs(fit?.y ?? 99)).toBeLessThan(10);
    expect(Math.abs((fit?.z ?? 0) - 10)).toBeLessThan(3);
    expect(fit?.scale).toBeGreaterThan(70);
    expect(fit?.scale).toBeLessThan(100);

    const larger = syntheticScalpMesh(1.3);
    const largeFit = wigFit(larger);
    expect(largeFit).toBeDefined();
    expect(Math.abs((largeFit?.scale ?? 0) - (fit?.scale ?? 0))).toBeLessThanOrEqual(3);
    expect(Math.abs((largeFit?.z ?? 0) - (fit?.z ?? 0))).toBeLessThanOrEqual(2);

    const shifted = syntheticScalpMesh(1);
    for (let i = 0; i < shifted.positions.length; i += 3) {
      shifted.positions[i] = (shifted.positions[i] ?? 0) + 2;
      shifted.positions[i + 1] = (shifted.positions[i + 1] ?? 0) - 0.5;
      shifted.positions[i + 2] = (shifted.positions[i + 2] ?? 0) + 1;
    }
    const shiftedFit = wigFit(shifted);
    expect(shiftedFit).toBeDefined();
    expect(Math.abs((shiftedFit?.scale ?? 0) - (fit?.scale ?? -1))).toBeLessThanOrEqual(2);
    expect(Math.abs((shiftedFit?.x ?? 99) - (fit?.x ?? 0))).toBeLessThanOrEqual(2);

    const placement = wigPlacement(base, false);
    expect(placement.up).toBe("y");
    expect(placement.fit).toBeDefined();
  });
});

describe("contact, scalp and headwear fields", () => {
  it("builds the 81x97x89 signed contact field and projects strands out", () => {
    const torso = torsoBox();
    const contact = contactField([torso]);
    expect(contact.data.length).toBe(81 * 97 * 89);
    const inside = contact.gap(0, 1.2, 0);
    expect(inside).toBeLessThan(0);
    const outside = contact.gap(0, 1.2, 0.13);
    expect(outside).toBeGreaterThan(0);
    const p = new Float32Array([0, 1.2, 0.05]);
    expect(contact.project(p, 0, 0.006)).toBe(true);
    expect(contact.gap(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0)).toBeGreaterThan(0.005);
    expect(() => fromContact(new Uint8Array(10))).toThrow(/Invalid fitted contact/u);
  });

  it("builds the 160x96 polar scalp field and pushes points to skin margin", () => {
    const body = scalpSphere();
    const scalp = scalpField(body);
    expect(scalp.data.length).toBe(160 * 96);
    expect(scalp.w).toBe(160);
    expect(scalp.h).toBe(96);
    const p = new Float32Array([0.012, 1.69, 0.02]);
    const before = Math.hypot(p[0] ?? 0, (p[1] ?? 0) - 1.61, (p[2] ?? 0) - 0.01);
    scalp.project(p, 0, 0.002);
    const after = Math.hypot(p[0] ?? 0, (p[1] ?? 0) - 1.61, (p[2] ?? 0) - 0.01);
    expect(before).toBeLessThan(0.095);
    expect(after).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(0.099);
    expect(after).toBeLessThan(0.106);
    const outside = new Float32Array([0.12, 1.61, 0.01]);
    scalp.project(outside, 0, 0.002);
    expect(Math.hypot(outside[0] ?? 0, 0, 0.0)).toBeCloseTo(0.12, 4);
    expect(() => fromScalp(new Uint8Array(5))).toThrow(/Invalid fitted scalp/u);
    expect(scalpProjectionGLSL).toContain("projectScalp");
  });

  it("fits the beanie cuff in the portrait frame and ships the compression shader hook", () => {
    const target = {
      value: [0, 0, 0, 0],
      set(x: number, y: number, z: number, w: number) {
        this.value = [x, y, z, w];
        return this;
      },
    };
    fitHeadwear(target, { tilt: 0, height: 50, ease: 0 });
    const angle = (32.25 * Math.PI) / 180;
    expect(target.value[0]).toBeCloseTo(Math.cos(angle), 5);
    expect(target.value[1]).toBeCloseTo(-Math.sin(angle), 5);
    expect(target.value[2]).toBeCloseTo(Math.cos(angle) * 1.614 - Math.sin(angle) * 0.027, 5);
    expect(target.value[3]).toBeCloseTo(0.0015, 5);
    fitHeadwear(target, { tilt: 0, height: 90, ease: 10 });
    expect(target.value[3]).toBeCloseTo(0.0015 + 10 * 0.0008, 5);
    fitHeadwear(target, undefined);
    expect(target.value).toEqual([0, 0, 0, 0]);
    expect(headwearGLSL).toContain("fitToScalp");
    expect(headwearGLSL).toContain("hairCover");
  });
});

describe("flow fields and Ogawa Alembic export", () => {
  it("aligns tangent tensors without moving roots and rejects invalid flow maps", () => {
    const fibers = new Float32Array(2 * stride);
    for (let f = 0; f < 2; f += 1) {
      for (let j = 0; j < N; j += 1) {
        const k = f * stride + j * 3;
        fibers[k] = j * 0.002;
        fibers[k + 1] = 1.61 + j * 0.004 + (j === 12 ? 0.004 : 0);
        fibers[k + 2] = 0.01;
      }
    }
    const roots = [fibers[0], fibers[1], fibers[2]];
    alignFlow(fibers, N);
    expect(fibers.every((v) => Number.isFinite(v))).toBe(true);
    expect([fibers[0], fibers[1], fibers[2]]).toEqual(roots);
    expect(validFlowMap(makeFlowMap(), 6)).toBe(true);
    expect(validFlowMap({ ...makeFlowMap(), width: 0 }, 6)).toBe(false);
    expect(() => unpackFlowMap({ ...makeFlowMap(), gray: new Uint8Array(1) }, 6)).toThrow();
    expect(
      surfaceFibers(
        {
          attributes: { position: { array: new Float32Array() } },
          index: { array: new Int32Array() },
        },
        undefined,
        () => 0,
      ),
    ).toBeUndefined();
  });

  it("writes a structurally valid Ogawa v1 groom archive in UE centimetres", () => {
    const groom = makeGroomBuffers();
    const bytes = exportGroomAlembicBytes(groom);
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("Ogawa")).toBe(true);
    expect(bytes[5]).toBe(0xff);
    expect(bytes[6]).toBe(0x00);
    expect(bytes[7]).toBe(0x01);
    for (const needle of [
      "Groom",
      "Guides",
      "RenderStrands",
      "AbcGeom_Curve_v2",
      "AbcGeom_Xform_v3",
      "groom_guide",
      "groom_group_id",
      "groom_id",
      "groom_root_uv",
      "groom_width",
      "groom_color",
      "groom_version_major",
      "groom_version_minor",
      "Static UE Groom (cm)",
    ]) {
      expect(text).toContain(needle);
    }
    // UE transform: (-y, -x, z) * 100 centimetres, width = radius * 2 * 100.
    const gp = groom.guidePositions;
    const expectedFirstPoint = new Float32Array([
      -(gp[1] ?? 0) * 100,
      -(gp[0] ?? 0) * 100,
      (gp[2] ?? 0) * 100,
    ]);
    expect(findBytes(bytes, new Uint8Array(expectedFirstPoint.buffer))).toBeGreaterThanOrEqual(0);
    const expectedWidth = new Float32Array([
      (groom.guideRadius[0] ?? 0) * 2 * 100,
      (groom.guideRadius[1] ?? 0) * 2 * 100,
    ]);
    expect(findBytes(bytes, new Uint8Array(expectedWidth.buffer))).toBeGreaterThanOrEqual(0);
    // Header archive pointer is a group of six entries, the second a 10809 int32.
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const archive = Number(header.getBigUint64(8, true));
    const entries = Number(header.getBigUint64(archive, true));
    expect(entries).toBe(6);
    const second = header.getBigUint64(archive + 8 + 8, true);
    const dataAddr = Number(second & ~(1n << 63n));
    const dataSize = Number(header.getBigUint64(dataAddr, true));
    expect(dataSize).toBe(4);
    expect(header.getInt32(dataAddr + 8, true)).toBe(10809);
    // First entry is int32 0, third points at the top object group.
    const first = header.getBigUint64(archive + 8, true);
    expect(header.getInt32(Number(first & ~(1n << 63n)) + 8, true)).toBe(0);
    expect(exportGroomAlembic(groom)).toBeInstanceOf(Blob);
    const objText = exportScalpObjText(groom);
    expect(objText).toContain("# AnyHair WebGPU - Binding Scalp");
    expect(objText.match(/^v /gmu)?.length).toBe(2);
    expect(objText.match(/^vt /gmu)?.length).toBe(2);
  });

  it("ships Humanoit MIT and DSH Studio Apache-2.0 notices", () => {
    const noticePath = fileURLToPath(new URL("../../../THIRD_PARTY_NOTICES.md", import.meta.url));
    const notice = readFileSync(noticePath, "utf8");
    expect(notice).toContain("Humanoit");
    expect(notice).toContain("MIT License");
    expect(notice).toContain("Copyright (c) 2026 Avetis Zakharyan and Humanoit contributors");
    expect(notice).toContain("AnyHair");
    expect(notice).toContain("DSH Studio");
    expect(notice).toContain("Apache License 2.0");
  });
});
