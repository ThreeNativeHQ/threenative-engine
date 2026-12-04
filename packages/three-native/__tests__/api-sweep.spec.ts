// PRD-960: the parity sweep's case generator. The sweep itself runs as the
// `native_engine_wasm_api_sweep` ctest over the Wasm ABI module; this spec pins how it expands types.
import { describe, expect, it } from "vitest";

import { argumentLists, compareBaseline, groupKey } from "../tests/compatibility/sweep.js";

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
      new Set(["A.ran()", "C.still()", "D.new()"]),
    );
    expect(result.fixed).toEqual(["A.ran()"]);
    expect(result.unrun).toEqual(["B.vanished()"]);
    expect(result.fresh.map((gap) => gap.id)).toEqual(["D.new()"]);
  });
});
