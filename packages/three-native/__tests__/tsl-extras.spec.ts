import { describe, expect, it } from "vitest";
import { defineTslExtras } from "../src/tsl-extras.js";

const opacity = { opacity: true };
const extras = defineTslExtras({ materialReferenceOpacity: opacity } as never);

describe("materialReference", () => {
  it("reads the drawn material's opacity, as three's materialReference('opacity', 'float')", () => {
    expect(extras.materialReference("opacity", "float")).toBe(opacity);
    expect(extras.materialReference("opacity")).toBe(opacity);
  });

  it("refuses any other material field by name", () => {
    expect(() => extras.materialReference("roughness", "float")).toThrow(
      /TN_NATIVE_MATERIAL_REFERENCE: materialReference\("roughness", "float"\)/,
    );
    expect(() => extras.materialReference("opacity", "vec3")).toThrow(
      /TN_NATIVE_MATERIAL_REFERENCE/,
    );
  });
});

// A node stub that records the operation chain, enough to read what an extra composes.
const node = (label: string): { label: string; mul: (other: unknown) => unknown } => ({
  label,
  mul: (other: unknown) =>
    node(`${label}*${typeof other === "number" ? other : (other as { label: string }).label}`),
});

describe("BRDF_Lambert and modelViewMatrix (PRD-1011)", () => {
  const composed = defineTslExtras({
    cameraViewMatrix: node("view"),
    modelWorldMatrix: node("model"),
  } as never);

  it("BRDF_Lambert is diffuseColor / pi, as three's BSDF/BRDF_Lambert.js", () => {
    expect(composed.BRDF_Lambert({ diffuseColor: node("albedo") } as never)).toMatchObject({
      label: `albedo*${1 / Math.PI}`,
    });
  });

  it("modelViewMatrix is cameraViewMatrix * modelWorldMatrix, as three's ModelNode.js", () => {
    expect(composed.modelViewMatrix).toMatchObject({ label: "view*model" });
  });
});

describe("reflectVector (PRD-1009)", () => {
  const label = (value: unknown) => (value as { label: string }).label;
  const composed = defineTslExtras({
    positionViewDirection: { negate: () => ({ label: "-viewDir" }) },
    normalView: { label: "normalView" },
    cameraWorldMatrix: { label: "cameraWorld" },
    reflect: (i: unknown, n: unknown) => ({ label: `reflect(${label(i)},${label(n)})` }),
    transformDirection: (d: unknown, m: unknown) => ({ label: `dir(${label(d)},${label(m)})` }),
  } as never);

  it("is reflectView in world space, as three's accessors/ReflectVector.js", () => {
    expect(composed.reflectView).toMatchObject({ label: "reflect(-viewDir,normalView)" });
    expect(composed.reflectVector).toMatchObject({
      label: "dir(reflect(-viewDir,normalView),cameraWorld)",
    });
  });
});

describe("modelWorldMatrixInverse (PRD-1008)", () => {
  it("is the inverse of modelWorldMatrix, as three's accessors/ModelNode.js", () => {
    const composed = defineTslExtras({
      modelWorldMatrix: { label: "model" },
      inverse: (m: unknown) => ({ label: `inverse(${(m as { label: string }).label})` }),
    } as never);
    expect(composed.modelWorldMatrixInverse).toMatchObject({ label: "inverse(model)" });
  });
});
