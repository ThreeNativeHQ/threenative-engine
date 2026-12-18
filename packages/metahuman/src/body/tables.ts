export type BodyVector = readonly [number, number, number];

export type BodyTape =
  | { readonly type: "Semantic"; readonly weights: readonly number[] }
  | {
      readonly type: "Axis" | "IndexedLine" | "Geodesic";
      readonly vertices: readonly number[];
      readonly normal?: BodyVector;
    }
  | {
      readonly type: "Circumference";
      readonly vertices: readonly number[];
      readonly normal: BodyVector;
    };

export function validateBodyTapes(tapes: readonly BodyTape[], vertexCount: number): void {
  for (const tape of tapes) {
    if (tape.type === "Semantic") {
      if (!tape.weights.length || !tape.weights.every(Number.isFinite))
        throw new RangeError("Invalid semantic tape weights");
      continue;
    }
    if (
      !["Axis", "IndexedLine", "Geodesic", "Circumference"].includes(tape.type) ||
      tape.vertices.length < 2 ||
      (tape.type === "Axis" && tape.vertices.length !== 2) ||
      (tape.type === "Circumference" && tape.vertices.length < 3) ||
      !tape.vertices.every((i) => Number.isInteger(i) && i >= 0 && i < vertexCount) ||
      (tape.normal && (tape.normal.length !== 3 || !tape.normal.every(Number.isFinite))) ||
      (tape.type === "Circumference" && !tape.normal?.some(Boolean))
    ) {
      throw new RangeError("Invalid body tape");
    }
  }
}
