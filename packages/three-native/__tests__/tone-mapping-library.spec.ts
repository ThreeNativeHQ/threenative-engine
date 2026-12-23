import { describe, expect, it } from "vitest";
import { defineToneMappingLibrary } from "../src/tone-mapping.js";

describe("the Wasm renderer's tone library", () => {
  it("keeps the first function of a mode, and installs the one that replaces it", () => {
    const installed: unknown[] = [];
    const library = defineToneMappingLibrary(
      () => ["color", "exposure"],
      (node) => installed.push(node),
    );
    library.addToneMapping(() => "neutral", 5);
    library.addToneMapping(() => "ignored", 5);
    library.apply(5);
    library.apply(5);
    expect(installed).toEqual(["neutral"]);
    // three's NodeLibrary holds its functions in this Map; removing one frees the mode.
    library.toneMappingNodes.delete(5);
    library.addToneMapping(() => "graded", 5);
    library.apply(5);
    library.apply(5);
    expect(installed).toEqual(["neutral", "graded"]);
  });
});
