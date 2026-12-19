import { writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

// Per-pixel gather without a registered world-space cache. Keep the native
// camera mapping, trace and shader body alongside the SDK's own quality tables.
export function stageScreen(out, source) {
  const screen = source("../../three-native/src/addons/screen-space");
  const world = source("look/world-environment");
  const named = (list, name) =>
    list.find((s) => (s.name ?? s.declarationList?.declarations[0].name)?.getText() === name);
  const initializer = (list, name) =>
    named(list, name).declarationList.declarations[0].initializer.getText();
  const camera = named(screen, "defineCameraMapping").body.statements;
  const trace = named(screen, "defineGiTrace").body.statements;
  const ssr = named(screen, "defineScreenSpaceReflections").body.statements.find(
    ts.isReturnStatement,
  ).expression.body.statements;
  const gi = named(screen, "defineScreenSpaceGi").body.statements.find(ts.isReturnStatement)
    .expression.body.statements;
  const projection = [
    "live",
    "term",
    "cameraNear",
    "column0",
    "column1",
    "column2",
    "column3",
    "viewZ",
    "viewPosition",
    "project",
    "projectRay",
    "projectRayDepthFirst",
  ].map((name) => named(camera, name).getText());
  const graph = named(gi, "graph")
    .getText()
    .replace(/const fallback = .*;/u, "const fallback = vec3(0,0,0);")
    .replace(/\}\)\.Else\(\(\) => \{[\s\S]*?\}\);/u, "});");
  if (graph.includes("options.")) throw new Error("Unstaged screen gather option");
  const tier = initializer(source("render/chain"), "RENDER_CHAIN_TIERS").split(" as const")[0];
  const quality = initializer(world, "SSGI_QUALITY");
  function select(name, values, keys) {
    return `export function ${name}(key:string){
     const table=${values};
     ${keys.map((k) => 'if(key==="' + k + '") return table.' + k + ";").join("\n")}
     throw new Error("Unknown screen quality "+key);
   }`;
  }
  writeFileSync(
    join(out, "screen.ts"),
    [
      'import { Break, If, Loop, Fn, clamp, dot, mix, reflect, float, int, max, min, normalize, smoothstep, uv, vec2, vec3, vec4, uniform, rtt, effectParameter } from "three/tsl";',
      'import { type PerspectiveCamera, type TslNode } from "three/webgpu";',
      select("chainSettings", tier, ["low", "medium", "high", "off"]),
      select("gatherSettings", quality, ["low", "medium", "high", "epic"]),
      ...["REFLECTION_CUTOFF", "REFLECTION_FADE"].map(
        (name) => "export " + named(world, name).getText(),
      ),
      ...[
        "STEPS",
        "REFINEMENTS",
        "MAX_LUMINANCE",
        "RAYS_PER_SLICE",
        "GI_MAX_STEPS",
        "GI_MAX_LUMINANCE",
      ].map((name) => named(screen, name).getText()),
      `export function reflections(camera:PerspectiveCamera,colorNode:TslNode,depthNode:TslNode,normalNode:TslNode,
      metalness:TslNode,roughness:TslNode,scale:number,distance:number,steps:number):TslNode {`,
      ...projection,
      ...["thickness", "intensity", "screenEdgeFade"].map((name) => named(ssr, name).getText()),
      "const maxDistance=float(distance),maxSteps=float(steps),maxRoughness=float(REFLECTION_CUTOFF);",
      named(ssr, "graph")
        .getText()
        .replace("options.reflectNonMetals === true ? 1 : 0", "1")
        .replace(
          "options.reflectNonMetals === true ? rough : rough.and(metalness.greaterThan(0))",
          "rough",
        ),
      'const result=rtt(graph); effectParameter(result,"resolutionScale",scale);return result; }',
      `export function gather(camera:PerspectiveCamera,colorNode:TslNode,depthNode:TslNode,normalNode:TslNode,
     scale:number,reach:number,quality:string):TslNode {`,
      ...projection,
      "const tier=gatherSettings(quality),radius=float(reach),sliceCount=float(tier.sliceCount),stepCount=float(tier.stepCount);",
      ...["thickness", "intensity", "screenEdgeFade"].map((name) => named(gi, name).getText()),
      named(trace, "march").getText(),
      named(trace, "shade").getText(),
      graph,
      'const result=rtt(graph); effectParameter(result,"resolutionScale",scale); effectParameter(result,"stage",1);return result; }',
    ]
      .join("\n")
      .replace(
        /\{ start: int\(0\), end: int\(([^)]+)\), type: "int", condition: "<" \}/gu,
        "int($1)",
      ),
  );
}
