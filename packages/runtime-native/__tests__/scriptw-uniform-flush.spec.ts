import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Color, Vector2, Vector3, Vector4 } from "three";
import ts from "typescript";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
// @ts-expect-error The spike uses an ESM generator without declaration files.
import { addTsl } from "../spikes/scriptc/tsl.mjs";

// Shooter's GpuSkyNode sets `sun.value.copy(...)` inside updateBefore and then draws its LUT quads in the same call.
// Three reads a uniform when it draws. Scriptw wrote an in-place edit only after updateBefore returned, so the sky LUTs
// were drawn with zero sun and zero cloud light (dusk sky, dark clouds) and never redrawn.
it("writes a uniform edited in place before a quad drawn inside a node's updateBefore", () => {
  const out = makeTempDirSync("tn-tsl-flush-");
  const support = join(out, "support.ts");
  writeFileSync(support, "");
  addTsl(out, { functions: [] });
  const js = ts.transpileModule(readFileSync(support, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const writes: number[][] = [];
  let next = 0;
  class Stub {
    handle = { id: 1 };
    setAttribute(): void {}
  }
  const natives: Record<string, unknown> = {
    scriptTslPush: () => 1,
    scriptTslCall: () => ++next,
    scriptTslUniform: (node: number, _count: number, x: number, y: number, z: number) => {
      writes.push([node, x, y, z]);
      return 1;
    },
  };
  const stubs = new Proxy({}, { get: (_t, k) => (k === "__esModule" ? false : Stub) });
  const { uniform, Node, QuadMesh, tslUpdateReferences, float } = new Function(
    "exports",
    "require",
    "Vector2",
    "Vector3",
    "Vector4",
    "Color",
    ...Object.keys(natives),
    `${js}\nreturn exports;`,
  )({}, () => stubs, Vector2, Vector3, Vector4, Color, ...Object.values(natives));
  let updates = 0;
  const seen: number[][] = [];
  class Sky extends Node {
    constructor() {
      super("vec3");
    }
    updateBeforeType = "frame";
    sun = uniform(new Vector3()).onRenderUpdate(() => {
      updates++;
    });
    setup() {
      return float(1);
    }
    updateBefore(frame: { renderer: { render(): void } }) {
      this.sun.value.set(1, 2, 3);
      const quad = new QuadMesh({});
      quad.render(frame.renderer);
      this.sun.value.set(4, 5, 6);
      quad.render(frame.renderer);
    }
  }
  const sky = new Sky();
  expect(sky.nodeId).toBeGreaterThan(0); // building the node registers it for the per-frame update
  const sun = sky.sun.nodeId;
  const renderer = {
    render() {
      seen.push(
        writes
          .filter((w) => w[0] === sun)
          .at(-1)
          ?.slice(1) ?? [],
      );
    },
  };
  tslUpdateReferences(null, null, 0, renderer);
  expect(seen).toEqual([
    [1, 2, 3],
    [4, 5, 6],
  ]);
  expect(updates).toBe(1);
  const sent = writes.length;
  new QuadMesh({}).render(renderer);
  expect(writes).toHaveLength(sent);
});
