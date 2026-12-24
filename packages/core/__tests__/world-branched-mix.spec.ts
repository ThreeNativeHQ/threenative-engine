import { BoxGeometry, Mesh } from "three";
import { cos, exp, positionWorld, sin, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial, type Node, WGSLNodeBuilder } from "three/webgpu";
import { expect, it } from "vitest";
import { branchedMix, triplanarMix } from "../src/world-branched-mix.js";

/** The fragment code of `node`, cut at each `if`: the part before the first one, then every branch. */
function branches(node: Node): string[] {
  const builder = new WGSLNodeBuilder(new Mesh(new BoxGeometry(), new MeshBasicNodeMaterial()), {
    backend: { capabilities: { getUniformBufferLimit: () => 65536 } },
    debug: { diagnostics: { keywords: false } },
    getMRT: () => null,
    hasFeature: () => false,
  } as never) as WGSLNodeBuilder & {
    setShaderStage(stage: string): void;
    flowStagesNode(node: Node, output: string): { code: string };
  };
  builder.setShaderStage("fragment");
  return builder.flowStagesNode(node, "vec4").code.split(/if \(/);
}

it("evaluates each side only inside the branch its weight opens", () => {
  // sin and cos mark the two sides.
  const near = vec4(sin(positionWorld.x));
  const far = vec4(cos(positionWorld.x));
  const blocks = branches(branchedMix(near, far, positionWorld.y));
  expect(blocks).toHaveLength(3);
  const [before, first, second] = blocks as [string, string, string];
  expect(before).not.toMatch(/sin|cos/);
  expect(first).toMatch(/< 1\.0/);
  expect(first).toMatch(/sin/);
  expect(first).not.toMatch(/cos/);
  expect(second).toMatch(/> 0\.0/);
  expect(second).toMatch(/cos/);
  expect(second).not.toMatch(/sin/);
});

it("reads a triplanar projection only inside the branch its share opens", () => {
  const blocks = branches(
    triplanarMix(
      vec4(sin(positionWorld.x)),
      vec4(cos(positionWorld.x)),
      vec4(exp(positionWorld.x)),
      positionWorld,
    ),
  );
  const marks = blocks.map((block) => block.match(/\b(sin|cos|exp)\b/g) ?? []);
  expect(marks).toEqual([[], ["sin"], ["cos"], ["exp"]]);
});
