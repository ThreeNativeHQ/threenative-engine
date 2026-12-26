// PRD-960: the parity sweep's case generator. The sweep itself runs as the
// `native_engine_wasm_api_sweep` ctest over the Wasm ABI module; this spec pins how it expands types.
import { describe, expect, it } from "vitest";

import {
  argumentLists,
  buildCases,
  compareBaseline,
  groupKey,
  runCases,
} from "../tests/compatibility/sweep.js";

const labels = (parameters: Parameters<typeof argumentLists>[0]) =>
  argumentLists(parameters)?.map((list) => list.label) ?? null;

describe("argumentLists", () => {
  it("tries every ColorRepresentation shape, one at a time", () => {
    expect(labels([{ name: "color", type: "ColorRepresentation", optional: false }])).toEqual([
      "Color",
      "hex",
      "'#ff8000'",
      "'skyblue'",
      "'rgb()'",
    ]);
  });

  it("varies one parameter while the others keep their base shape", () => {
    expect(
      labels([
        { name: "index", type: "number", optional: false },
        { name: "color", type: "Color", optional: false },
      ]),
    ).toEqual(["1, Color", "0, Color", "2, Color"]);
  });

  it("skips a method whose required parameter has no modelled shape, not guesses it", () => {
    expect(labels([{ name: "thing", type: "SomethingElse", optional: false }])).toBeNull();
  });

  it("stops at the first optional parameter it cannot build", () => {
    expect(
      labels([
        { name: "recursive", type: "boolean", optional: false },
        { name: "thing", type: "SomethingElse", optional: true },
      ]),
    ).toEqual(["true", "false"]);
  });
});

describe("groupKey", () => {
  it("folds the numbers out of one root cause", () => {
    expect(groupKey("Error: TN_ABI_6: index 3 outside 0..2")).toBe(
      groupKey("TN_ABI_6: index 7 outside 0..9"),
    );
  });
});

describe("compareBaseline", () => {
  it("counts a listed gap as fixed only when its case ran", () => {
    const result = compareBaseline(
      ["A.ran()", "B.vanished()", "C.still()"],
      [
        { id: "C.still()", detail: "x" },
        { id: "D.new()", detail: "y" },
      ],
      { "A.ran()": "pass", "C.still()": "throws", "D.new()": "missing" },
    );
    expect(result.fixed).toEqual(["A.ran()"]);
    expect(result.unrun).toEqual(["B.vanished()"]);
    expect(result.fresh.map((gap) => gap.id)).toEqual(["D.new()"]);
  });
});

it("keeps skipped, opaque and removed cases open even when a constructor probe passes", () => {
  class A {}
  class B {}
  const upstream = { A, B };
  const cases = [
    { id: "A.ok()", owner: "A", run: () => 4 },
    { id: "B.blocked()", owner: "B", run: () => 4 },
    {
      id: "A.refused()",
      owner: "A",
      run: () => {
        throw Error("invalid input");
      },
    },
    { id: "A.opaque()", owner: "A", run: () => ({}) },
  ];
  const { gaps, outcomes, probes } = runCases(cases, upstream, () => ({ A }));
  expect(probes).toEqual({ A: "pass", B: "class" });
  expect(outcomes).toEqual({
    "A.ok()": "pass",
    "B.blocked()": "class-blocked",
    "A.refused()": "upstream-refused",
    "A.opaque()": "unsupported",
  });
  const known = [...cases.map((c) => c.id), "A.removed()", "new B()"];
  expect(compareBaseline(known, gaps, outcomes)).toEqual({
    fixed: ["A.ok()"],
    fresh: [],
    unrun: ["B.blocked()", "A.refused()", "A.opaque()", "A.removed()"],
  });
});

it("does not clear removed constructors, unobserved effects or numeric mismatches", () => {
  class A {}
  const upstream = { A };
  const { outcomes } = runCases(
    [
      { id: "A.dispose()", owner: "A", run: () => undefined },
      { id: "A.far", run: (ns) => (ns === upstream ? Number.POSITIVE_INFINITY : 5) },
      { id: "A.x", run: (ns) => (ns === upstream ? -0 : 0) },
    ],
    upstream,
    () => ({ A }),
  );
  expect(outcomes).toEqual({
    "A.dispose()": "unsupported",
    "A.far": "mismatch",
    "A.x": "mismatch",
  });
  expect(compareBaseline(["new A()"], [], outcomes).unrun).toEqual(["new A()"]);
});

it("requires the same rotation after a void lookAt call", () => {
  class A {
    quaternion = { x: 0, y: 0, z: 0, w: 1 };
    lookAt() {
      this.quaternion.y = 1;
    }
  }
  class NoOp extends A {
    override lookAt() {}
  }
  const { cases } = buildCases({ A }, new Map());
  expect(runCases(cases, { A }, () => ({ A: NoOp })).outcomes["A.lookAt()"]).toBe("mismatch");
  expect(runCases(cases, { A }, () => ({ A })).outcomes["A.lookAt()"]).toBe("pass");
});
