import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { Color, Matrix4 } from "three";
import { describe, expect, it, vi } from "vitest";
import {
  hairStations as N,
  applyBrushEdit,
  applyShapePreview,
  balancePins,
  brushEdit,
  commitShape,
  commitTrim,
  crossings,
  cutBounds,
  cutLine,
  cutSource,
  cutSweep,
  fiberKey,
  guideRootPositions,
  guideWidth,
  hairGuides as guides,
  lockSweep,
  packDye,
  packLockWidth,
  paintRoots,
  paintSelectedGuides,
  pickLocks,
  pigmentSampler,
  planEditReset,
  planSelectionEdit,
  preset,
  refineFollowers,
  refinementRows,
  rootLength,
  rootLine,
  rootMaterial,
  rootVariation,
  sculptStroke,
  selectGuides,
  setGuideWidth,
  setRefinement,
  settings,
  shapePreviewDelta,
  shapeStroke,
  staggerEnd,
  hairStride as stride,
  style,
  trimFibers,
  unpackLockWidth,
  validRefinement,
  writeLockGroup,
} from "../src/hair/index.js";
import type {
  IBaseGroom,
  IFiberProjection,
  IHairHit,
  IHairRecipe,
  IStyledGroom,
} from "../src/hair/index.js";

function identityRig(): {
  camera: { matrixWorld: Matrix4; matrixWorldInverse: Matrix4; projectionMatrix: Matrix4 };
  root: { matrixWorld: Matrix4 };
} {
  return {
    camera: {
      matrixWorld: new Matrix4(),
      matrixWorldInverse: new Matrix4(),
      projectionMatrix: new Matrix4(),
    },
    root: { matrixWorld: new Matrix4() },
  };
}

function screenFiberProjection(options?: {
  guidesCount?: number;
  y?: number;
  depth?: number;
  x0?: number;
  dx?: number;
}): IFiberProjection {
  const count = options?.guidesCount ?? 1;
  const y = options?.y ?? 100;
  const depthValue = options?.depth ?? 1;
  const x0 = options?.x0 ?? 50;
  const dx = options?.dx ?? 4;
  const points = new Float32Array(count * stride);
  const out = new Float32Array(count * stride);
  for (let fiber = 0; fiber < count; fiber += 1) {
    for (let j = 0; j < N; j += 1) {
      const k = fiber * stride + j * 3;
      points[k] = x0 + j * dx;
      points[k + 1] = y;
      points[k + 2] = depthValue;
      out[k] = 0;
      out[k + 1] = 1.61;
      out[k + 2] = 0.1 + j * 0.001;
    }
  }
  return {
    points,
    perspective: false,
    depth: () => depthValue + 1,
    fibers: {
      out,
      ids: Uint16Array.from({ length: count }, (_, i) => i),
    },
    base: { src: out, cut: "waves" },
    zones: new Uint8Array(guides).fill(1),
    w: 400,
    h: 300,
  };
}

function simpleBase(cut = "waves"): IBaseGroom {
  const { src } = preset(cut);
  return { src, cut };
}

describe("scissors knot redistribution and trim cycles", () => {
  it("keeps the minimum cut, redistributes retained stations and stays stable across edit/reset cycles", () => {
    const base = simpleBase("waves");
    const recipe = settings("waves");
    const original = base.src.slice();

    commitTrim(recipe, [
      [0, 12.25],
      [0, 10.5],
      [7, 8.0],
    ]);
    const edit = recipe.edits.find((e) => e.op === "Scissors");
    expect(edit?.cuts).toEqual([0, 10.5, 7, 8]);

    const run = (): { out: Float32Array; times: Float32Array } => {
      const fibers = {
        out: base.src.slice(),
        ids: Uint16Array.from({ length: guides }, (_, i) => i),
        times: undefined as Float32Array | undefined,
      };
      trimFibers(base, fibers, recipe);
      return { out: fibers.out, times: fibers.times as Float32Array };
    };
    const first = run();
    // Fiber 0's knots are redistributed over original stations 0..10.5.
    for (let j = 0; j < N; j += 1) {
      const t = first.times[j] ?? 0;
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(10.5 + 1e-4);
      const k = Math.min(Math.floor(t), 10);
      const f = Math.min(1, t - k);
      for (let d = 0; d < 3; d += 1) {
        const a = original[k * 3 + d] ?? 0;
        const b = original[(k + 1) * 3 + d] ?? 0;
        expect(first.out[j * 3 + d] ?? 0).toBeCloseTo(a + (b - a) * f, 5);
      }
      if (j) expect(t).toBeGreaterThanOrEqual(first.times[j - 1] ?? 0);
    }
    expect(first.times[N - 1]).toBeCloseTo(10.5, 4);
    expect(first.out[0]).toBe(original[0]);
    // Fiber 7 uses its own cut.
    expect(first.times[7 * N + N - 1]).toBeCloseTo(8, 4);
    // Untouched fiber 23 keeps every original station.
    for (let j = 0; j < N; j += 1) expect(first.times[23 * N + j]).toBe(j);
    expect(first.out.subarray(23 * stride, 24 * stride)).toEqual(
      original.subarray(23 * stride, 24 * stride),
    );

    // A later, shallower cut never lengthens the existing cut.
    commitTrim(recipe, [[0, 14]]);
    expect(recipe.edits.find((e) => e.op === "Scissors")?.cuts).toEqual([0, 10.5, 7, 8]);
    const again = run();
    expect(again.out).toEqual(first.out);
    expect(again.times).toEqual(first.times);

    // Reset removes the Scissors edit and restores the untouched base path.
    const zones = new Uint8Array(guides).fill(1);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const plan = planEditReset(recipe, base, zones, {}, "Cut");
      expect(plan.affected).toBeGreaterThan(0);
      expect(plan.motion).toBe(true);
      plan.apply(recipe);
      expect(recipe.edits.find((e) => e.op === "Scissors")).toBeUndefined();
      expect(base.src.slice()).toEqual(original);
      commitTrim(recipe, [
        [0, 10.5],
        [7, 8],
      ]);
      const rerun = run();
      expect(rerun.out).toEqual(first.out);
      expect(rerun.times).toEqual(first.times);
    }
  });

  it("keys cascade children by ordinal and guide, and cuts source height reversibly", () => {
    const base: IBaseGroom = { ...simpleBase("cascade"), wispStart: 474 };
    const count = 64;
    const keys = new Set<number>();
    for (let i = 0; i < count; i += 1) keys.add(fiberKey(base, count, i));
    expect(keys.size).toBe(count);
    expect(fiberKey(base, count, 2)).toBeGreaterThanOrEqual(0);

    const src = new Float32Array(guides * stride);
    const fibers = new Float32Array(guides * stride);
    for (let i = 0; i < src.length; i += 3) {
      src[i] = 0.001;
      src[i + 1] = 1.68;
      src[i + 2] = 0.002;
      fibers[i] = 0.001;
      fibers[i + 1] = 1.68 - (i / src.length) * 0.3;
      fibers[i + 2] = 0.002;
    }
    const links = Uint16Array.from({ length: guides }, (_, i) => i);
    const follicleIds = Uint32Array.from({ length: guides }, (_, i) => i);
    const bounds = cutBounds({ fibers });
    expect(bounds.min).toBeGreaterThanOrEqual(500);
    expect(bounds.max).toBeLessThan(1700);
    const recipe = settings("custom");
    expect(cutSource({ src, fibers, links, follicleIds }, recipe).fibers).toBe(fibers);
    recipe.endHeight = 1550;
    recipe.tipVariation = 5;
    const cut = cutSource({ src, fibers, links, follicleIds }, recipe);
    expect(cut.fibers.every((v) => Number.isFinite(v))).toBe(true);
    expect(cut.fibers.length).toBe(fibers.length);
    expect(cut.src.length).toBe(src.length);
  });
});

describe("root-line smoothstep inverse and guide-width packing", () => {
  it("inverts the hairGrowth smoothstep centre for a straight strand", () => {
    const projection = screenFiberProjection();
    const recipe = { rootFeather: 14, rootLength: 0 };
    const sweep = rootLine(projection, { x: 100, y: 80 }, {}, recipe);
    // Crossing at station segment 12..13 at fraction 0.5 -> arc = 12.5 mm.
    const hits = sweep({ x: 100, y: 120 });
    expect(hits.size).toBe(1);
    const hit = hits.get(0);
    if (!hit) throw new Error("Missing root-line hit.");
    const seed = (1 - 0.72) / 0.56;
    const factor = 0.77 + 0.15 * seed;
    expect(hit.offset).toBeCloseTo((12.5 - 7) / factor, 5);
    expect(hit.segment).toBeCloseTo(12, 5);
    expect(hit.screenFraction).toBeCloseTo(0.5, 5);
    expect(sweep.path.length).toBe(2);

    const shifted = rootLine(projection, { x: 100, y: 80 }, {}, { rootFeather: 14, rootLength: 5 });
    const shiftedHit = shifted({ x: 100, y: 120 }).get(0);
    if (!shiftedHit) throw new Error("Missing shifted root-line hit.");
    expect(shiftedHit.offset).toBeCloseTo((12.5 - 7) / factor - 5, 5);

    // A wider feather moves the transition centre later.
    const feathered = rootLine(
      projection,
      { x: 100, y: 80 },
      {},
      { rootFeather: 20, rootLength: 0 },
    );
    const featheredHit = feathered({ x: 100, y: 120 }).get(0);
    expect(featheredHit?.offset).toBeCloseTo((12.5 - 10) / factor, 5);
  });

  it("packs guide widths and keeps float32 lock IDs exact", () => {
    const recipe = settings("waves");
    expect(guideWidth(recipe, 0)).toBe(1);
    setGuideWidth(recipe, [1, 5], 120);
    expect(recipe.guideWidths?.length).toBe(guides);
    expect(guideWidth(recipe, 1)).toBeCloseTo(1.2, 6);
    expect(recipe.guideWidths?.[0]).toBe(100);
    setGuideWidth(recipe, [1, 5], 100);
    expect(recipe.guideWidths).toBeUndefined();
    expect(() => setGuideWidth(recipe, [0], 49)).toThrow();
    expect(() => setGuideWidth(recipe, [guides], 100)).toThrow();

    expect(packLockWidth(7, 100)).toBe(7);
    for (const percent of [50, 97, 120, 133, 180]) {
      const packed = Math.fround(packLockWidth(7, percent));
      expect(unpackLockWidth(packed)).toEqual({ lock: 7, percent });
    }
    const legacy = Math.fround(packLockWidth(-2, 100));
    expect(unpackLockWidth(legacy)).toEqual({ lock: -2, percent: 100 });
  });
});

describe("depth-aware picking, brushes and Shape 0.01 mm deltas", () => {
  it("picks visible guides and sweeps scissors and brush cuts", () => {
    const projection = screenFiberProjection();
    const hits = pickLocks(projection, { x: 70, y: 100 }, { size: 20, strength: 100 });
    expect(hits.length).toBe(1);
    const hit = hits[0];
    expect(hit?.id).toBe(0);
    expect(hit?.weight).toBeGreaterThan(0);
    expect(hit?.station).toBeGreaterThan(3);
    expect(hit?.station).toBeLessThan(7);

    const sweep = lockSweep(projection, { x: 60, y: 100 }, { size: 16, strength: 100 });
    const swept = sweep({ x: 90, y: 100 });
    expect(swept.has(0)).toBe(true);

    const cut = cutSweep(projection, { x: 70, y: 80 }, 10, 0, 0.03);
    const cutHits = cut({ x: 70, y: 120 });
    expect(cutHits.size).toBe(1);
    const t = cutHits.get(0)?.t;
    expect(t).toBeGreaterThan(1);
    expect(t).toBeLessThan(5);

    const blade = crossings(projection, { x: 70, y: 80 }, { x: 70, y: 120 });
    expect(blade.size).toBe(1);
    expect(blade.get(0)?.t).toBeGreaterThan(3);
    expect(blade.get(0)?.t).toBeLessThan(7);

    const recipe = settings("waves");
    const count = cutLine(recipe, projection, { x: 70, y: 80 }, { x: 70, y: 120 });
    expect(count).toBe(1);
    expect(recipe.edits.find((e) => e.op === "Scissors")?.cuts?.length).toBe(2);

    const edit = brushEdit("Comb", [[0, 0.75]], 0.5, [0.01, -0.02, 0]);
    expect(edit.op).toBe("Comb");
    applyBrushEdit(recipe, edit);
    expect(recipe.edits.some((e) => e.op === "Comb")).toBe(true);
    expect(() => brushEdit("Comb", [[0, 2]], 0.5)).toThrow();

    const roots: { rootOffsets?: number[]; strandDetail?: boolean } = {};
    paintRoots(roots, [[3, 0.5]], 20);
    expect(roots.rootOffsets?.[3]).toBe(10);
    expect(roots.strandDetail).toBe(true);
    paintRoots(roots, [[3, 1]], 0);
    expect(roots.rootOffsets).toBeUndefined();

    const plan = planSelectionEdit(
      settings("waves"),
      {
        out: new Float32Array(guides * stride),
        holds: new Float32Array(guides),
        zones: new Uint8Array(guides).fill(2),
      },
      { zone: 2, tool: "Tint", strength: 50 },
    );
    expect(plan?.count).toBe(guides);
    expect(rootVariation(3)).toBe(rootVariation(3));
    expect(rootVariation(3)).not.toBe(rootVariation(4));
  });

  it("applies Shape strokes as exact 0.01 mm integer deltas and compacts/reset cycles", () => {
    const base = simpleBase("waves");
    const recipe = settings("waves");
    const projection = screenFiberProjection();
    const rig = identityRig();
    const hit: IHairHit = {
      id: 0,
      station: 9.5,
      weight: 1,
      fiber: 0,
      x: 140,
      y: 100,
      depth: 1,
      distance: 0,
      segment: 9,
      fraction: 0.5,
      screenFraction: 0.5,
    };
    const project = { ...projection, w: 200, h: 200 };
    const stroke = shapeStroke(
      project,
      [hit],
      rig.camera,
      rig.root,
    )([
      { x: 140, y: 100 },
      { x: 150, y: 100 },
    ]);
    expect(stroke?.op).toBe("Shape");
    if (!stroke) throw new Error("Missing shape stroke.");
    const firstHit = (stroke.hits as [number, number[]][] | undefined)?.[0];
    if (!firstHit) throw new Error("Missing shape stroke hit.");
    const [id, path] = firstHit;
    expect(id).toBe(0);
    expect(path[0]).toBeGreaterThanOrEqual(10);
    expect(path.length).toBe(1 + 3 * (N - (path[0] ?? 0)));
    expect(path.every((v) => Number.isInteger(v))).toBe(true);
    expect(path.some((v, i) => i > 0 && v !== 0)).toBe(true);

    const styled = style(base, recipe, guideRootPositions(base.src));
    const styledWith = style(base, { ...recipe, edits: [stroke] }, guideRootPositions(base.src));
    const first = path[0] ?? 0;
    const changed = styledWith.out.findIndex((v, i) => v !== styled.out[i]);
    expect(changed).toBeGreaterThanOrEqual(first * 3);
    for (let j = first; j < N; j += 1) {
      for (let d = 0; d < 3; d += 1) {
        const index = j * 3 + d;
        expect((styledWith.out[index] ?? 0) - (styled.out[index] ?? 0)).toBeCloseTo(
          (path[1 + (j - first) * 3 + d] ?? 0) * 0.00001,
          8,
        );
      }
    }
    const preview = shapePreviewDelta(stroke, 1);
    expect(preview[first * 4]).toBeCloseTo((path[1] ?? 0) * 0.00001, 8);
    const guidesOut = base.src.slice(0, stride);
    const shifted = applyShapePreview(guidesOut, stroke);
    expect(shifted.length).toBe(guidesOut.length);
    expect(shifted[N * 3 - 1] ?? 0).toBeCloseTo(
      (guidesOut[N * 3 - 1] ?? 0) + (path[path.length - 1] as number) * 0.00001,
      8,
    );

    const cycles: string[] = [];
    const zones = new Uint8Array(guides).fill(1);
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const target = settings("waves");
      commitShape(target, stroke);
      const merged = style(base, target, guideRootPositions(base.src)).out;
      cycles.push(Array.from(merged.subarray(0, stride)).join(","));
      // A second additive trace merges into the same Shape edit row.
      commitShape(target, stroke);
      const doubled = style(base, target, guideRootPositions(base.src)).out;
      expect((doubled[first * 3] ?? 0) - (styled.out[first * 3] ?? 0)).toBeCloseTo(
        (path[1] ?? 0) * 0.00001 * 2,
        6,
      );
      const plan = planEditReset(target, base, zones, {}, "Shape");
      expect(plan.affected).toBeGreaterThan(0);
      plan.apply(target);
      expect(target.edits.length).toBe(0);
      expect(planEditReset(target, base, zones, {}, "Shape").affected).toBe(0);
    }
    expect(cycles[1]).toBe(cycles[0]);
    expect(cycles[2]).toBe(cycles[0]);

    const styledAll: IStyledGroom = {
      out: base.src.slice(),
      holds: new Float32Array(guides),
      zones: new Uint8Array(guides).fill(1),
    };
    const k12 = 12 * 3;
    const sx = ((styledAll.out[k12] ?? 0) + 1) * 100;
    const sy = (1 - (styledAll.out[k12 + 1] ?? 0)) * 100;
    const sculpt = sculptStroke(
      styledAll,
      { tool: "Sculpt", size: 40, strength: 80 },
      { w: 200, h: 200 },
      [{ id: 0, station: 12 }],
      rig.camera,
      rig.root,
    )([
      { x: sx - 5, y: sy },
      { x: sx + 5, y: sy },
    ]);
    expect(sculpt?.op).toBe("Shape");
    if (!sculpt) throw new Error("Missing sculpt stroke.");
    const sculptGroom = { edits: [] as IHairRecipe["edits"] };
    commitShape(sculptGroom, sculpt);
    expect(sculptGroom.edits.length).toBe(1);
  });
});

describe("lock refinement, pins, dye, groups and reset", () => {
  it("keeps Refine rows valid, agitates followers and staggers tips deterministically", () => {
    const recipe = settings("waves");
    setRefinement(recipe, [3, 4], [40, null, 10]);
    setRefinement(recipe, [3], [-25, 50, 2]);
    const rows = refinementRows(recipe);
    expect(rows).toEqual([
      [3, -25, 50, 2],
      [4, 40, 0, 10],
    ]);
    expect(validRefinement(rows, guides)).toBe(true);
    expect(validRefinement([[guides, 0, 0, 0]], guides)).toBe(false);
    setRefinement(recipe, [4], [0, 0, 0]);
    expect(refinementRows(recipe)).toEqual([[3, -25, 50, 2]]);
    setRefinement(recipe, [3], [0, 0, 0]);
    expect(refinementRows(recipe)).toBeUndefined();

    const base = simpleBase("waves");
    const out = base.src.slice(0, 2 * stride);
    const guide = base.src.slice(0, stride);
    const before = out.slice();
    refineFollowers(out, Uint16Array.from([0, 1]), guide, [[0, 60, 40, 0]], stride);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);
    expect(Array.from(out).join(",")).not.toBe(Array.from(before).join(","));
    const out2 = base.src.slice(0, stride);
    const stagger = staggerEnd(out2, 0, N, 11, 15);
    expect(stagger).toBeGreaterThanOrEqual(0);
    expect(stagger).toBeLessThanOrEqual(N - 1);
    expect(staggerEnd(out2, 0, N, 11, 15)).toBe(stagger);
  });

  it("balances pins on head-supported bands and packs root dye/length", () => {
    const out = new Float32Array(stride);
    for (let j = 0; j < N; j += 1) {
      const k = j * 3;
      out[k] = 0;
      out[k + 1] = 1.72 - j * 0.004;
      out[k + 2] = 0.01;
    }
    const pin = balancePins(
      {
        out,
        holds: new Float32Array([0]),
        zones: new Uint8Array([1]),
      },
      1,
    );
    expect(pin?.op).toBe("Pin");
    expect(pin?.hits?.length).toBe(1);
    expect((pin?.hits as [number, number][] | undefined)?.[0]?.[1]).toBeGreaterThan(0.5);

    const dye = packDye(0.5, 0.045);
    expect(dye).toBeLessThan(-1);
    const packedWeight = -1 - dye;
    expect(Math.round(packedWeight) % 4096).toBe(Math.round(0.5 * 4095));
    expect(packDye(0.5)).toBe(0.5);
    const recipe = settings("waves");
    recipe.strandDetail = true;
    recipe.rootLength = 12;
    recipe.rootFeather = 14;
    recipe.rootColor = "#302522";
    expect(rootLength(recipe, 0)).toBeCloseTo(0.012, 6);
    recipe.rootOffsets = new Array(guides).fill(0);
    recipe.rootOffsets[2] = 8;
    expect(rootLength(recipe, 2)).toBeCloseTo(0.02, 6);
    expect(rootMaterial(recipe)?.rootSpan).toEqual([0.012, 0.014]);
    const sampler = pigmentSampler(recipe, new Color(0.5, 0.5, 0.5));
    const rootColor = sampler(0.5, 0, 0, 0);
    const rootR = rootColor.r;
    expect(rootR).toBeGreaterThan(0);
    const tipColor = sampler(0.5, 0, 1, 2);
    expect(tipColor.r).not.toBe(rootR);
  });

  it("selects guide groups, writes named lock groups and resets only the requested edits", () => {
    expect([...selectGuides(undefined, [1, 2], "Replace")].sort()).toEqual([1, 2]);
    expect(() => selectGuides(undefined, [guides], "Replace")).toThrow();
    expect([...selectGuides(new Set([1]), [2], "Add")].sort()).toEqual([1, 2]);
    expect(selectGuides(undefined, [1, 2], "Remove", 4).has(3)).toBe(true);
    const recipe = settings("waves");
    writeLockGroup(recipe, "Fringe", [1, 2, 4]);
    expect(recipe.lockGroups?.[0]).toEqual({ name: "Fringe", guides: [1, 2, 4] });
    expect(() => writeLockGroup(recipe, "FRINGE", [3])).toThrow();
    expect(() => writeLockGroup(recipe, " bad", [3])).toThrow();
    expect(() => writeLockGroup(recipe, "Sides", [3], 5)).toThrow(/Invalid lock group index/u);
    writeLockGroup(recipe, undefined, [], 0, true);
    expect(recipe.lockGroups).toBeUndefined();

    const base = simpleBase("waves");
    const styled = style(base, recipe, guideRootPositions(base.src));
    const ui = { tool: "Tint", strength: 100 };
    expect(paintSelectedGuides(recipe, styled, { ...ui, zone: 1 })).toBeGreaterThan(0);
    expect(recipe.edits.some((e) => e.op === "Tint")).toBe(true);
    const zones = new Uint8Array(guides).fill(1);
    const before = recipe.edits.length;
    const tintPlan = planEditReset(recipe, base, zones, {}, "Tint");
    expect(tintPlan.count).toBe(guides);
    tintPlan.apply(recipe);
    expect(recipe.edits.length).toBe(before - 1);
    expect(planEditReset(recipe, base, zones, {}, "Tint").affected).toBe(0);

    setGuideWidth(recipe, [4], 130);
    recipe.rootOffsets = new Array(guides).fill(0);
    recipe.rootOffsets[4] = 12;
    const all = planEditReset(recipe, base, zones, {}, "All");
    expect(all.affected).toBeGreaterThan(0);
    all.apply(recipe);
    expect(recipe.edits).toEqual([]);
    expect(recipe.rootOffsets).toBeUndefined();
    expect(recipe.guideWidths).toBeUndefined();
  });
});

describe("AnyHair mesh-to-groom solver", () => {
  it("converts a synthetic cap into bounded strands and rejects bad mesh indices", async () => {
    const { solveMeshToGroom } = await import("../src/hair/mesh-solve.js");
    const { hairCap, capOptions, solveCap } = await import("./hair-anyhair-cap.js");
    const groom = await solveCap(solveMeshToGroom);
    expect(groom.renderCount).toBeGreaterThan(0);
    expect(groom.renderCount).toBeLessThanOrEqual(256);
    expect(groom.renderPositions.every(Number.isFinite)).toBe(true);
    const { exportAnyHairAlembicBytes } = await import("../src/hair/index.js");
    const alembic = exportAnyHairAlembicBytes(groom);
    expect(new TextDecoder().decode(alembic.subarray(0, 5))).toBe("Ogawa");
    const cap = hairCap();
    cap.indices[0] = -1;
    await expect(solveMeshToGroom(cap, capOptions())).rejects.toThrow("Invalid AnyHair mesh");
    let minimum = Number.POSITIVE_INFINITY;
    for (const [positions, offsets] of [
      [groom.renderPositions, groom.renderOffsets],
      [groom.guidePositions, groom.guideOffsets],
    ] as const) {
      for (let curve = 0; curve < offsets.length - 1; curve++) {
        for (
          let point = (offsets[curve] as number) + 1;
          point < (offsets[curve + 1] as number);
          point++
        ) {
          const i = point * 3;
          const radius = Math.hypot(
            positions[i] as number,
            positions[i + 1] as number,
            positions[i + 2] as number,
          );
          minimum = Math.min(minimum, radius - 0.095);
        }
      }
    }
    expect(minimum * 1000, "non-pin clearance in millimetres").toBeGreaterThanOrEqual(1.5);
  });

  it("rejects a corrupt binary before instantiating the non-isolated WASM", async () => {
    vi.resetModules();
    const fetchAsset = vi.fn(async (url: URL) => {
      if (url.pathname.endsWith(".wasm")) return new Response(new Uint8Array([0, 1, 2]));
      return new Response(await readFile(url));
    });
    vi.stubGlobal("fetch", fetchAsset);
    vi.stubGlobal("crossOriginIsolated", false);
    const instantiate = vi.spyOn(WebAssembly, "instantiate");
    try {
      const { solveMeshToGroom } = await import("../src/hair/mesh-solve.js");
      expect(fetchAsset).not.toHaveBeenCalled();
      const { hairCap, capOptions } = await import("./hair-anyhair-cap.js");
      await expect(solveMeshToGroom(hairCap(), capOptions())).rejects.toThrow(
        "TN_MH_WASM_CHECKSUM",
      );
      expect(instantiate).not.toHaveBeenCalled();
      expect(fetchAsset.mock.calls.map(([url]) => url.pathname.split("/").at(-1)).sort()).toEqual([
        "checksums.json",
        "mesh_to_groom.wasm",
      ]);
    } finally {
      instantiate.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.skipIf(!process.env.TN_ANYHAIR_CONTRACT)(
    "matches desktop C++ positions within 0.1 mm",
    async () => {
      const { solveMeshToGroom } = await import("../src/hair/mesh-solve.js");
      const { solveMeshToGroom: nativeSolve } = await import("../src/hair/native.js");
      const { hairCap, capOptions, solveCap } = await import("./hair-anyhair-cap.js");
      const nativeExec = process.env.TN_ANYHAIR_CONTRACT as string;
      const wasm = await solveCap(solveMeshToGroom);
      await expect(nativeSolve(hairCap(), capOptions())).rejects.toThrow(
        "TN_NATIVE_ANYHAIR_MISSING",
      );
      const solveAnyHair = vi.fn((request: ArrayBuffer) => {
        const result = execFileSync(nativeExec, [], {
          input: new Uint8Array(request),
          maxBuffer: 128 * 1024 * 1024,
        });
        return Uint8Array.from(result).buffer;
      });
      vi.stubGlobal("__THREENATIVE_NATIVE__", { metahuman: { solveAnyHair } });
      try {
        const native = await nativeSolve(hairCap(), capOptions());
        const desktop = await solveMeshToGroom(hairCap(), capOptions());
        expect(solveAnyHair).toHaveBeenCalledTimes(2);
        expect(desktop.renderPositions).toEqual(native.renderPositions);
        expect(native.renderOffsets).toEqual(wasm.renderOffsets);
        expect(native.guideOffsets).toEqual(wasm.guideOffsets);
        expect(native.renderLockId).toEqual(wasm.renderLockId);
        expect(native.guideLockId).toEqual(wasm.guideLockId);
        let worst = 0;
        for (const [a, b] of [
          [native.renderPositions, wasm.renderPositions],
          [native.guidePositions, wasm.guidePositions],
        ] as const) {
          for (let i = 0; i < a.length; i += 3) {
            worst = Math.max(
              worst,
              Math.hypot(
                (a[i] as number) - (b[i] as number),
                (a[i + 1] as number) - (b[i + 1] as number),
                (a[i + 2] as number) - (b[i + 2] as number),
              ),
            );
          }
        }
        expect(worst * 1000, "largest point delta in millimetres").toBeLessThanOrEqual(0.1);
        console.info(
          `AnyHair: ${wasm.guideCount} guides, ${wasm.renderCount} strands, max delta ${(worst * 1000).toFixed(6)} mm`,
        );
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});
