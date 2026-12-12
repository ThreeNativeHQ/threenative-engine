import { writeFileSync } from "node:fs";
import { join } from "node:path";

// The native player exposes the stock Unreal tone curve. Non-identity grading
// and authored curve overrides remain outside its typed option surface.
export function stageFilmic(out, source) {
  const core = source("look/filmic-tone-mapping")[0].getSourceFile().text;
  const section = (begin, end) => {
    const a = core.indexOf(begin);
    const b = core.indexOf(end, a);
    if (a < 0 || b < 0) throw new Error("Core filmic mapping changed at " + begin);
    return core.slice(a, b);
  };
  const shader = [
    'import {Matrix3} from "three";',
    'import {toneMappingColor,uniform} from "three/tsl";',
    section("import {\n  abs,", "export function redModifierWeight"),
    section("export const EXPAND_AP1", "export function expandAmount"),
    section("const AP1_LUMA", "function expandAp1"),
    section("const PRE_SATURATION", "function smooth("),
    section("const EIGHT_BIT_STEP", "export function filmicToneMappingNode"),
    `export function nativeFilmic():TslNode {
      const c=FILMIC_CURVE;
      const apply=applyMatrix;
      const luma=vec3(...AP1_LUMA);
      const toAp1=SRGB_TO_AP1;
      const color=toneMappingColor();
      const exposure=uniform(1).setName("toneMappingExposure");
    `,
    section("let lit: Node<", "  };\n}")
      .replace("if (gradingActive(grade)) ap1 = gradeNode(ap1);", "")
      .replace(/const post =\s+grade\.toneCurveAmount[^;]+;/, "const post=filmed;"),
    "}",
  ];
  writeFileSync(
    join(out, "filmic.ts"),
    shader
      .join("\n")
      .replace(/\bNode(<"\w+">)?/g, "TslNode")
      .replaceAll("vec3(...AP1_LUMA)", "vec3(AP1_LUMA[0],AP1_LUMA[1],AP1_LUMA[2])")
      .replace(/type Mat3 = readonly \[[^;]+;/, "type Mat3=readonly number[];"),
  );
}
