import { writeFileSync } from "node:fs";
import { join } from "node:path";

// The native player exposes the stock Unreal tone curve with core's colour grade.
// Authored curve overrides remain outside its typed option surface.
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
    // Core's grade: Unreal's neutral defaults, validation, white balance and per-range controls.
    section("function multiply(m: Mat3", "function correctBlue"),
    section("const at = (v", "/** What a game passes"),
    section("/** Refuses a value", "/** Fills the defaults"),
    section("const same = ", "const smoothstep = (lo"),
    // Core resolves a mapped option type by record spread. The native options name each field.
    `interface IGradeControlsOptions { readonly saturation?: Vec4; readonly contrast?: Vec4; readonly gamma?: Vec4; readonly gain?: Vec4; readonly offset?: Vec4 }
    export interface ColorGradeOptions {
      readonly whiteTemp?: number; readonly whiteTint?: number; readonly temperatureMode?: "whiteBalance" | "colorTemperature";
      readonly toneCurveAmount?: number; readonly global?: IGradeControlsOptions; readonly shadows?: IGradeControlsOptions;
      readonly midtones?: IGradeControlsOptions; readonly highlights?: IGradeControlsOptions;
      readonly shadowsMax?: number; readonly highlightsMin?: number; readonly highlightsMax?: number;
    }
    function control(range: string, name: string, given: Vec4 | undefined, neutral: Vec4): Vec4 {
      const v = given ?? neutral;
      if (v.length !== 4 || !v.every(Number.isFinite))
        throw new Error("colorGrade." + range + "." + name + " needs [red, green, blue, master], got " + JSON.stringify(v) + ".");
      return v;
    }
    function controls(range: string, given: IGradeControlsOptions | undefined): IGradeControls {
      return {
        saturation: control(range, "saturation", given?.saturation, NEUTRAL_CONTROLS.saturation),
        contrast: control(range, "contrast", given?.contrast, NEUTRAL_CONTROLS.contrast),
        gamma: control(range, "gamma", given?.gamma, NEUTRAL_CONTROLS.gamma),
        gain: control(range, "gain", given?.gain, NEUTRAL_CONTROLS.gain),
        offset: control(range, "offset", given?.offset, NEUTRAL_CONTROLS.offset),
      };
    }
    export function resolveColorGrade(o: ColorGradeOptions = {}): IColorGrade {
      const g: IColorGrade = {
        whiteTemp: o.whiteTemp ?? COLOR_GRADE.whiteTemp,
        whiteTint: o.whiteTint ?? COLOR_GRADE.whiteTint,
        temperatureMode: o.temperatureMode ?? COLOR_GRADE.temperatureMode,
        toneCurveAmount: o.toneCurveAmount ?? COLOR_GRADE.toneCurveAmount,
        global: controls("global", o.global),
        shadows: controls("shadows", o.shadows),
        midtones: controls("midtones", o.midtones),
        highlights: controls("highlights", o.highlights),
        shadowsMax: o.shadowsMax ?? COLOR_GRADE.shadowsMax,
        highlightsMin: o.highlightsMin ?? COLOR_GRADE.highlightsMin,
        highlightsMax: o.highlightsMax ?? COLOR_GRADE.highlightsMax,
      };
      validateGrade(g);
      return g;
    }`,
    section("const EIGHT_BIT_STEP", "export function filmicToneMappingNode"),
    `export function nativeFilmic(grade: IColorGrade = COLOR_GRADE):TslNode {
      const c=FILMIC_CURVE;
      const apply=applyMatrix;
      const luma=vec3(...AP1_LUMA);
      const color=toneMappingColor();
      const exposure=uniform(1).setName("toneMappingExposure");
    `,
    section("  const toAp1 = whiteBalanceActive(grade)", "  return (color, exposure) => {"),
    section("let lit: Node<", "  };\n}"),
    "}",
  ];
  writeFileSync(
    join(out, "filmic.ts"),
    shader
      .join("\n")
      .replace(/\bNode(<"\w+">)?/g, "TslNode")
      .replaceAll(/vec3\(\.\.\.([\w.]+)\)/g, "vec3($1[0],$1[1],$1[2])")
      .replace(/type Mat3 = readonly \[[^;]+;/, "type Mat3=readonly number[];"),
  );
}
